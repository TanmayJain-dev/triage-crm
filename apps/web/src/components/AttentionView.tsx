import { useState } from 'react';
import { CheckCircle2, Circle, ClipboardPaste, GitCompare, Terminal } from 'lucide-react';
import type { Bucket, Capture, Item } from '@triage/shared';
import { ConflictCard } from './ConflictCard.tsx';

interface AttentionViewProps {
  items: Item[];
  captures: Capture[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onToggleDone: (item: Item) => void;
  onResolveConflict: (
    conflictItem: Item,
    resolution: 'keep_server' | 'apply_mine' | 'keep_both'
  ) => void;
  onQuickPasteCapture: (rawText: string) => void;
  onOpenAiWithText: (text: string) => void;
  onSimulateConflict: () => void;
}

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
  selectedId,
  onSelect,
  onToggleDone,
  onResolveConflict,
  onQuickPasteCapture,
  onOpenAiWithText,
  onSimulateConflict,
}: AttentionViewProps) {
  const [pasteText, setPasteText] = useState('');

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

  return (
    <div className="max-w-[960px] mx-auto px-5 md:px-8 py-6 space-y-7">
      {/* Quick paste-to-capture box */}
      <form
        onSubmit={handlePasteSubmit}
        className="space-y-2 pb-5"
        style={{ borderBottom: '1px solid var(--t-line)' }}
      >
        <div className="flex items-center justify-between text-xs" style={{ color: 'var(--t-ink-3)' }}>
          <span className="flex items-center gap-1.5">
            <ClipboardPaste size={13} strokeWidth={1.5} />
            <span>Paste circular, notice, or raw note into Inbox</span>
          </span>
          <button
            type="button"
            onClick={onSimulateConflict}
            className="flex items-center gap-1.5 text-xs row-hover px-2 py-1 rounded cursor-pointer"
            style={{ color: 'var(--t-ink-3)' }}
          >
            <GitCompare size={12} strokeWidth={1.5} />
            <span>Simulate conflict</span>
          </button>
        </div>
        <textarea
          rows={2}
          value={pasteText}
          onChange={(e) => setPasteText(e.target.value)}
          placeholder="Paste WhatsApp forward, MAIT circular text, or email snippet..."
          className="w-full rounded-[7px] px-3 py-2 text-[13px] leading-relaxed resize-y focus:outline-none"
          style={{
            backgroundColor: 'var(--t-surface)',
            color: 'var(--t-ink-1)',
          }}
        />
        {pasteText.trim() && (
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => onOpenAiWithText(pasteText.trim())}
              className="h-7 px-2.5 rounded-[6px] flex items-center gap-1.5 text-xs row-hover cursor-pointer"
              style={{ color: 'var(--t-ink-2)' }}
            >
              <Terminal size={12} strokeWidth={1.5} />
              <span>Preview with AI</span>
            </button>
            <button
              type="submit"
              className="h-7 px-3 rounded-[6px] text-xs font-medium cursor-pointer"
              style={{ backgroundColor: 'var(--t-primary-bg)', color: 'var(--t-primary-fg)' }}
            >
              Save to inbox
            </button>
          </div>
        )}
      </form>

      {/* Sync Conflicts First */}
      {conflicts.length > 0 && (
        <section className="space-y-3">
          <div
            className="text-[11px] font-medium uppercase tracking-[0.06em]"
            style={{ color: 'var(--t-accent)' }}
          >
            Sync conflicts ({conflicts.length})
          </div>
          <div className="space-y-3">
            {conflicts.map((conflict) => (
              <ConflictCard
                key={conflict.id}
                item={conflict}
                onResolve={(res) => onResolveConflict(conflict, res)}
              />
            ))}
          </div>
        </section>
      )}

      {/* Raw Captures from Web Share / Telegram / Gmail / Paste */}
      {inboxCaptures.length > 0 && (
        <section className="space-y-1">
          <div
            className="text-[11px] font-medium uppercase tracking-[0.06em] px-2 pb-1.5"
            style={{ color: 'var(--t-ink-3)' }}
          >
            Incoming captures ({inboxCaptures.length})
          </div>
          <div style={{ borderTop: '1px solid var(--t-line)' }}>
            {inboxCaptures.map((cap) => (
              <div
                key={cap.id}
                className="px-2 py-3 flex items-start justify-between gap-4"
                style={{ borderBottom: '1px solid var(--t-line)' }}
              >
                <div className="min-w-0 space-y-1">
                  <div className="text-[13px] leading-relaxed whitespace-pre-wrap break-words">
                    {(cap.rawText ?? '').slice(0, 280)}
                  </div>
                  <div className="text-[11px] font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
                    {cap.channel} · {formatDue(cap.updatedAt)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenAiWithText(cap.rawText ?? '')}
                  className="h-7 px-2.5 rounded-[6px] text-xs shrink-0 row-hover cursor-pointer"
                  style={{ color: 'var(--t-ink-2)', backgroundColor: 'var(--t-surface)' }}
                >
                  Triage with AI
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Inbox Items */}
      <section className="space-y-1">
        <div
          className="text-[11px] font-medium uppercase tracking-[0.06em] px-2 pb-1.5"
          style={{ color: 'var(--t-ink-3)' }}
        >
          Inbox items ({inboxItems.length})
        </div>

        {inboxItems.length === 0 ? (
          <div className="py-10 text-center text-xs" style={{ color: 'var(--t-ink-3)' }}>
            Inbox zero. New captures and high-priority circulars will appear here.
          </div>
        ) : (
          <div style={{ borderTop: '1px solid var(--t-line)' }}>
            {inboxItems.map((item) => {
              const selected = item.id === selectedId;
              const isDone = item.status === 'done';
              return (
                <div
                  key={item.id}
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
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
