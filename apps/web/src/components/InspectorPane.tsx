import { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Check, FileText, Terminal, Trash2, X } from 'lucide-react';
import { BUCKETS, ITEM_STATUSES, formatRelativeTime } from '@triage/shared';
import type { Bucket, Item, ItemStatus, Project } from '@triage/shared';
import { Select } from './Select.tsx';

const BUCKET_LABELS: Record<Bucket, string> = {
  academic: 'Academics',
  project: 'Engineering',
  career: 'Career',
  notice: 'Notices',
  stash: 'Stash',
  personal: 'Personal',
};

const STATUS_LABELS: Record<ItemStatus, string> = {
  inbox: 'Inbox',
  backlog: 'Backlog',
  todo: 'Todo',
  in_progress: 'In progress',
  waiting: 'Waiting',
  done: 'Done',
  archived: 'Archived',
};

const PRIORITY_OPTIONS = [
  { value: 3, label: 'High' },
  { value: 2, label: 'Normal' },
  { value: 1, label: 'Low' },
  { value: 0, label: 'Backlog' },
];

type InspectorTab = 'details' | 'notes';

interface InspectorPaneProps {
  open: boolean;
  item: Item | null;
  projects: Project[];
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
  projects,
  lastSeq,
  unsyncedCount,
  onClose,
  onUpdateItem,
  onDeleteItem,
  onReviewWithAi,
  onOpenNotes,
}: InspectorPaneProps) {
  const prefersReducedMotion = useReducedMotion();
  const [tab, setTab] = useState<InspectorTab>('details');
  const [title, setTitle] = useState(item?.title ?? '');
  const [bodyMd, setBodyMd] = useState(item?.bodyMd ?? '');
  const [dueDate, setDueDate] = useState('');

  useEffect(() => {
    setTitle(item?.title ?? '');
    setBodyMd(item?.bodyMd ?? '');
    setDueDate(item?.dueAt ? item.dueAt.slice(0, 10) : '');
  }, [item?.id, item?.version]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && item && (
        <motion.aside
          initial={prefersReducedMotion ? false : { x: 24, opacity: 0 }}
          animate={{ x: 0, opacity: 1 }}
          exit={prefersReducedMotion ? { opacity: 0 } : { x: 24, opacity: 0 }}
          transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
          className="fixed top-0 md:top-12 bottom-0 right-0 z-[1100] w-full max-w-[380px] flex flex-col"
          style={{
            backgroundColor: 'var(--t-elevated)',
            borderLeft: '1px solid var(--t-line-strong)',
            boxShadow: 'var(--t-shadow-drawer)',
          }}
        >
          {/* Underline tabs with motion layoutId */}
          <div
            className="px-5 pt-3.5 flex items-center justify-between gap-2"
            style={{ borderBottom: '1px solid var(--t-line)' }}
          >
            <div className="flex items-center gap-5">
              {(['details', 'notes'] as InspectorTab[]).map((t) => {
                const active = tab === t;
                return (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setTab(t)}
                    className="relative pb-2.5 text-xs capitalize cursor-pointer"
                    style={{
                      color: active ? 'var(--t-ink-1)' : 'var(--t-ink-3)',
                      fontWeight: active ? 500 : 400,
                    }}
                  >
                    {t}
                    {active && (
                      <motion.span
                        layoutId="inspector-tab-underline"
                        className="absolute left-0 right-0 bottom-0 h-[2px]"
                        style={{ backgroundColor: 'var(--t-ink-1)' }}
                        transition={{ duration: 0.15 }}
                      />
                    )}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={onClose}
              className="mb-2 h-7 w-7 rounded-[6px] flex items-center justify-center row-hover cursor-pointer"
              style={{ color: 'var(--t-ink-3)' }}
              aria-label="Close details"
              title="Close (Esc)"
            >
              <X size={15} strokeWidth={1.5} />
            </button>
          </div>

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
              className="w-full bg-transparent text-[16px] font-semibold leading-snug tracking-[-0.015em]"
              style={{ color: 'var(--t-ink-1)' }}
              aria-label="Item title"
            />

            {tab === 'details' && (
              <div className="space-y-4">
                <div className="divide-y text-xs" style={{ borderColor: 'var(--t-line)' }}>
                  <div className="py-2 flex items-center justify-between gap-3" style={{ borderBottom: '1px solid var(--t-line)' }}>
                    <span style={{ color: 'var(--t-ink-3)' }}>Status</span>
                    <Select
                      size="sm"
                      align="right"
                      ariaLabel="Status"
                      value={item.status}
                      onChange={(nextStatus) => onUpdateItem(item, { status: nextStatus })}
                      options={ITEM_STATUSES.map((st) => ({
                        value: st,
                        label: STATUS_LABELS[st],
                      }))}
                      className="min-w-[140px]"
                    />
                  </div>

                  <div className="py-2 flex items-center justify-between gap-3" style={{ borderBottom: '1px solid var(--t-line)' }}>
                    <span style={{ color: 'var(--t-ink-3)' }}>Bucket</span>
                    <Select
                      size="sm"
                      align="right"
                      ariaLabel="Bucket"
                      value={item.bucket}
                      onChange={(nextBucket) => onUpdateItem(item, { bucket: nextBucket })}
                      options={BUCKETS.map((b) => ({
                        value: b,
                        label: BUCKET_LABELS[b],
                      }))}
                      className="min-w-[140px]"
                    />
                  </div>

                  <div className="py-2 flex items-center justify-between gap-3" style={{ borderBottom: '1px solid var(--t-line)' }}>
                    <span style={{ color: 'var(--t-ink-3)' }}>Project</span>
                    <Select
                      size="sm"
                      align="right"
                      ariaLabel="Project"
                      value={item.projectId ?? ''}
                      onChange={(nextId) => onUpdateItem(item, { projectId: nextId || null })}
                      options={[
                        { value: '', label: 'None' },
                        ...projects
                          .filter((p) => !p.deletedAt)
                          .map((p) => ({ value: p.id, label: p.name })),
                      ]}
                      className="min-w-[140px] max-w-[196px]"
                    />
                  </div>

                  <div className="py-2 flex items-center justify-between gap-3" style={{ borderBottom: '1px solid var(--t-line)' }}>
                    <label htmlFor="inspector-due-date" style={{ color: 'var(--t-ink-3)' }}>
                      Due date
                    </label>
                    <input
                      id="inspector-due-date"
                      type="date"
                      value={dueDate}
                      onChange={(e) => {
                        setDueDate(e.target.value);
                        onUpdateItem(item, {
                          dueAt: e.target.value ? `${e.target.value}T23:59:00+05:30` : null,
                        });
                      }}
                      className="h-7 px-2 rounded-[6px] font-mono-num"
                      style={{
                        backgroundColor: 'var(--t-surface)',
                        color: 'var(--t-ink-1)',
                        border: '1px solid var(--t-line)',
                      }}
                    />
                  </div>

                  <div className="py-2 flex items-center justify-between gap-3" style={{ borderBottom: '1px solid var(--t-line)' }}>
                    <span style={{ color: 'var(--t-ink-3)' }}>Priority</span>
                    <Select
                      size="sm"
                      align="right"
                      ariaLabel="Priority"
                      value={item.priority}
                      onChange={(nextPriority) => onUpdateItem(item, { priority: nextPriority })}
                      options={PRIORITY_OPTIONS}
                      className="min-w-[140px]"
                    />
                  </div>
                </div>

                <label className="flex items-center gap-2 text-xs cursor-pointer" style={{ color: 'var(--t-ink-2)' }}>
                  <input
                    type="checkbox"
                    checked={item.isMilestone}
                    onChange={(e) => onUpdateItem(item, { isMilestone: e.target.checked })}
                    className="w-3.5 h-3.5 rounded cursor-pointer"
                    style={{ accentColor: 'var(--t-accent)' }}
                  />
                  <span>Show as milestone on timeline</span>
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
                  placeholder="Write notes or details..."
                  className="w-full rounded-[7px] p-3 text-[13px] leading-relaxed resize-y"
                  style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-1)' }}
                />
                <button
                  type="button"
                  onClick={onOpenNotes}
                  className="h-7 px-3 rounded-[6px] flex items-center gap-1.5 text-xs row-hover cursor-pointer"
                  style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-2)' }}
                >
                  <FileText size={13} strokeWidth={1.5} />
                  <span>Open Notes</span>
                </button>
              </div>
            )}
          </div>

          <div className="p-4 space-y-2.5" style={{ borderTop: '1px solid var(--t-line)' }}>
            <div className="flex items-center justify-between text-[11px] font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
              <span>Updated {formatRelativeTime(item.updatedAt)}</span>
              <span>{unsyncedCount > 0 ? `${unsyncedCount} pending` : `seq ${lastSeq}`}</span>
            </div>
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
        </motion.aside>
      )}
    </AnimatePresence>
  );
}
