import { useEffect, useState } from 'react';
import { Check, FileText, Terminal, Trash2, X } from 'lucide-react';
import { BUCKETS, ITEM_STATUSES } from '@triage/shared';
import type { Bucket, Item, ItemStatus } from '@triage/shared';

type InspectorTab = 'details' | 'notes' | 'sync';

interface InspectorPaneProps {
  open: boolean;
  item: Item | null;
  lastSeq: number;
  unsyncedCount: number;
  onClose: () => void;
  onUpdateItem: (item: Item, patch: Partial<Item>) => void;
  onDeleteItem: (item: Item) => void;
  onReviewWithAi: (item: Item) => void;
  onOpenNotes: () => void;
}

export function InspectorPane({
  open,
  item,
  lastSeq,
  unsyncedCount,
  onClose,
  onUpdateItem,
  onDeleteItem,
  onReviewWithAi,
  onOpenNotes,
}: InspectorPaneProps) {
  const [tab, setTab] = useState<InspectorTab>('details');
  const [title, setTitle] = useState(item?.title ?? '');
  const [bodyMd, setBodyMd] = useState(item?.bodyMd ?? '');
  const [dueDate, setDueDate] = useState('');

  useEffect(() => {
    setTitle(item?.title ?? '');
    setBodyMd(item?.bodyMd ?? '');
    setDueDate(item?.dueAt ? item.dueAt.slice(0, 10) : '');
  }, [item?.id, item?.version]);

  if (!open || !item) return null;

  return (
    <aside
      className="fixed inset-y-0 right-0 z-30 w-full max-w-[380px] flex flex-col"
      style={{
        backgroundColor: 'var(--t-elevated)',
        borderLeft: '1px solid var(--t-line-strong)',
        boxShadow: 'var(--t-shadow-drawer)',
      }}
    >
      {/* Top bar with folk-style underline tabs */}
      <div
        className="px-5 pt-3.5 flex items-center justify-between gap-2"
        style={{ borderBottom: '1px solid var(--t-line)' }}
      >
        <div className="flex items-center gap-4">
          {(['details', 'notes', 'sync'] as InspectorTab[]).map((t) => {
            const active = tab === t;
            return (
              <button
                key={t}
                type="button"
                onClick={() => setTab(t)}
                className="pb-2.5 text-xs capitalize cursor-pointer"
                style={{
                  color: active ? 'var(--t-ink-1)' : 'var(--t-ink-3)',
                  fontWeight: active ? 500 : 400,
                  borderBottom: active ? '2px solid var(--t-ink-1)' : '2px solid transparent',
                }}
              >
                {t}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={onClose}
          className="mb-2 h-7 w-7 rounded-[6px] flex items-center justify-center row-hover cursor-pointer"
          style={{ color: 'var(--t-ink-3)' }}
          aria-label="Close inspector"
          title="Close inspector (Esc)"
        >
          <X size={15} strokeWidth={1.5} />
        </button>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto subtle-scroll p-5 space-y-5">
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => {
            if (title.trim() && title.trim() !== item.title) {
              onUpdateItem(item, { title: title.trim() });
            }
          }}
          className="w-full bg-transparent text-[16px] font-medium leading-snug tracking-[-0.01em] focus:outline-none"
          style={{ color: 'var(--t-ink-1)' }}
          aria-label="Item title"
        />

        {tab === 'details' && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="space-y-1">
                <label className="block" style={{ color: 'var(--t-ink-3)' }}>
                  Status
                </label>
                <select
                  value={item.status}
                  onChange={(e) => onUpdateItem(item, { status: e.target.value as ItemStatus })}
                  className="w-full h-8 px-2 rounded-[6px]"
                  style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-1)' }}
                >
                  {ITEM_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {st.replace('_', ' ')}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label className="block" style={{ color: 'var(--t-ink-3)' }}>
                  Bucket
                </label>
                <select
                  value={item.bucket}
                  onChange={(e) => onUpdateItem(item, { bucket: e.target.value as Bucket })}
                  className="w-full h-8 px-2 rounded-[6px] capitalize"
                  style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-1)' }}
                >
                  {BUCKETS.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label className="block" style={{ color: 'var(--t-ink-3)' }}>
                  Due date
                </label>
                <input
                  type="date"
                  value={dueDate}
                  onChange={(e) => {
                    setDueDate(e.target.value);
                    onUpdateItem(item, {
                      dueAt: e.target.value ? `${e.target.value}T23:59:00+05:30` : null,
                    });
                  }}
                  className="w-full h-8 px-2 rounded-[6px] font-mono-num"
                  style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-1)' }}
                />
              </div>

              <div className="space-y-1">
                <label className="block" style={{ color: 'var(--t-ink-3)' }}>
                  Priority
                </label>
                <select
                  value={item.priority}
                  onChange={(e) => onUpdateItem(item, { priority: Number(e.target.value) })}
                  className="w-full h-8 px-2 rounded-[6px] font-mono-num"
                  style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-1)' }}
                >
                  <option value={3}>P3 · High</option>
                  <option value={2}>P2 · Normal</option>
                  <option value={1}>P1 · Low</option>
                  <option value={0}>P0 · Backlog</option>
                </select>
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs cursor-pointer" style={{ color: 'var(--t-ink-2)' }}>
              <input
                type="checkbox"
                checked={item.isMilestone}
                onChange={(e) => onUpdateItem(item, { isMilestone: e.target.checked })}
              />
              <span>Milestone on Roadmap timeline</span>
            </label>

            <div className="flex items-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => onUpdateItem(item, { status: item.status === 'done' ? 'todo' : 'done' })}
                className="flex-1 h-8 rounded-[7px] flex items-center justify-center gap-1.5 text-xs font-medium cursor-pointer"
                style={{ backgroundColor: 'var(--t-primary-bg)', color: 'var(--t-primary-fg)' }}
              >
                <Check size={13} strokeWidth={1.75} />
                <span>{item.status === 'done' ? 'Reopen' : 'Complete'}</span>
              </button>

              <button
                type="button"
                onClick={() => onReviewWithAi(item)}
                className="h-8 px-3 rounded-[7px] flex items-center gap-1.5 text-xs row-hover cursor-pointer"
                style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-2)' }}
              >
                <Terminal size={13} strokeWidth={1.5} />
                <span>AI propose</span>
              </button>
            </div>
          </div>
        )}

        {tab === 'notes' && (
          <div className="space-y-3">
            <textarea
              value={bodyMd}
              onChange={(e) => setBodyMd(e.target.value)}
              onBlur={() => {
                if (bodyMd !== item.bodyMd) {
                  onUpdateItem(item, { bodyMd });
                }
              }}
              rows={12}
              placeholder="Write notes or circular details..."
              className="w-full rounded-[7px] p-3 text-[13px] leading-relaxed resize-y focus:outline-none"
              style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-1)' }}
            />
            <button
              type="button"
              onClick={onOpenNotes}
              className="h-7 px-3 rounded-[6px] flex items-center gap-1.5 text-xs row-hover cursor-pointer"
              style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-2)' }}
            >
              <FileText size={13} strokeWidth={1.5} />
              <span>Open Notes workspace</span>
            </button>
          </div>
        )}

        {tab === 'sync' && (
          <div className="space-y-2.5 text-xs font-mono-num" style={{ color: 'var(--t-ink-2)' }}>
            <div className="flex justify-between py-1.5" style={{ borderBottom: '1px solid var(--t-line)' }}>
              <span style={{ color: 'var(--t-ink-3)' }}>Version</span>
              <span>v{item.version}</span>
            </div>
            <div className="flex justify-between py-1.5" style={{ borderBottom: '1px solid var(--t-line)' }}>
              <span style={{ color: 'var(--t-ink-3)' }}>Global cursor</span>
              <span>seq {lastSeq}</span>
            </div>
            <div className="flex justify-between py-1.5" style={{ borderBottom: '1px solid var(--t-line)' }}>
              <span style={{ color: 'var(--t-ink-3)' }}>Strict outbox</span>
              <span>{unsyncedCount} unsynced</span>
            </div>
            <div className="flex justify-between py-1.5" style={{ borderBottom: '1px solid var(--t-line)' }}>
              <span style={{ color: 'var(--t-ink-3)' }}>Updated</span>
              <span>{new Date(item.updatedAt).toLocaleString('en-IN')}</span>
            </div>
          </div>
        )}
      </div>

      <div className="p-4" style={{ borderTop: '1px solid var(--t-line)' }}>
        <button
          type="button"
          onClick={() => {
            onDeleteItem(item);
            onClose();
          }}
          className="w-full h-8 rounded-[7px] flex items-center justify-center gap-1.5 text-xs row-hover cursor-pointer"
          style={{ color: 'var(--t-danger)' }}
        >
          <Trash2 size={13} strokeWidth={1.5} />
          <span>Delete item</span>
        </button>
      </div>
    </aside>
  );
}
