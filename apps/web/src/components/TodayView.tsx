import { useMemo, useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronRight, Circle, Plus } from 'lucide-react';
import type { Bucket, Item } from '@triage/shared';

interface TodayViewProps {
  items: Item[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onToggleDone: (item: Item) => void;
  onQuickAdd: (title: string) => void;
}

function dotColor(bucket: Bucket): string {
  if (bucket === 'academic') return 'var(--t-dot-acad)';
  if (bucket === 'project') return 'var(--t-dot-eng)';
  if (bucket === 'career') return 'var(--t-dot-career)';
  return 'var(--t-dot-notice)';
}

function startOfDayMs(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

function formatDueLabel(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-IN', { month: 'short', day: 'numeric' });
}

export function TodayView({
  items,
  selectedId,
  onSelect,
  onToggleDone,
  onQuickAdd,
}: TodayViewProps) {
  const [quickTitle, setQuickTitle] = useState('');
  const [showDone, setShowDone] = useState(false);

  const groups = useMemo(() => {
    const now = new Date();
    const todayStart = startOfDayMs(now);
    const tomorrowStart = todayStart + 86_400_000;
    const weekEnd = todayStart + 7 * 86_400_000;

    const overdue: Item[] = [];
    const today: Item[] = [];
    const thisWeek: Item[] = [];
    const later: Item[] = [];
    const done: Item[] = [];

    for (const item of items) {
      if (item.deletedAt || item.status === 'archived') continue;
      if (item.status === 'done') {
        done.push(item);
        continue;
      }

      if (!item.dueAt) {
        if (item.status === 'inbox' || item.priority === 3) {
          today.push(item);
        } else {
          later.push(item);
        }
        continue;
      }

      const dueMs = new Date(item.dueAt).getTime();
      if (Number.isNaN(dueMs)) {
        later.push(item);
      } else if (dueMs < todayStart) {
        overdue.push(item);
      } else if (dueMs < tomorrowStart) {
        today.push(item);
      } else if (dueMs < weekEnd) {
        thisWeek.push(item);
      } else {
        later.push(item);
      }
    }

    return { overdue, today, thisWeek, later, done };
  }, [items]);

  const handleQuickSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = quickTitle.trim();
    if (!cleaned) return;
    onQuickAdd(cleaned);
    setQuickTitle('');
  };

  const activeSections: Array<{ key: string; label: string; rows: Item[]; isOverdue?: boolean }> = [
    { key: 'overdue', label: 'OVERDUE', rows: groups.overdue, isOverdue: true },
    { key: 'today', label: 'TODAY', rows: groups.today },
    { key: 'week', label: 'THIS WEEK', rows: groups.thisWeek },
    { key: 'later', label: 'LATER', rows: groups.later },
  ];

  const totalOpen =
    groups.overdue.length + groups.today.length + groups.thisWeek.length + groups.later.length;

  return (
    <div className="max-w-[960px] mx-auto px-5 md:px-8 py-6 space-y-6">
      {/* Inline borderless quick-add row */}
      <form
        onSubmit={handleQuickSubmit}
        className="flex items-center gap-3 pb-3"
        style={{ borderBottom: '1px solid var(--t-line)' }}
      >
        <Plus size={16} strokeWidth={1.5} style={{ color: 'var(--t-ink-3)' }} className="shrink-0" />
        <input
          type="text"
          value={quickTitle}
          onChange={(e) => setQuickTitle(e.target.value)}
          placeholder="Add task, deadline, or notice… (Enter to save)"
          className="flex-1 bg-transparent text-[14px] focus:outline-none"
          style={{ color: 'var(--t-ink-1)' }}
          aria-label="Quick add task"
        />
        {quickTitle.trim() && (
          <button
            type="submit"
            className="h-7 px-3 rounded-[6px] text-xs font-medium cursor-pointer"
            style={{ backgroundColor: 'var(--t-primary-bg)', color: 'var(--t-primary-fg)' }}
          >
            Add
          </button>
        )}
      </form>

      {totalOpen === 0 && groups.done.length === 0 ? (
        <div className="py-16 text-center space-y-2">
          <div className="text-sm font-medium">All clear for today</div>
          <p className="text-xs m-0" style={{ color: 'var(--t-ink-3)' }}>
            Type above and press Enter to queue your first item into the offline outbox.
          </p>
        </div>
      ) : (
        <div className="space-y-7">
          {activeSections.map((sec) => {
            if (sec.rows.length === 0) return null;
            return (
              <section key={sec.key} className="space-y-1">
                <div className="flex items-center justify-between px-2 pb-1.5">
                  <span
                    className="text-[11px] font-medium uppercase tracking-[0.06em]"
                    style={{ color: sec.isOverdue ? 'var(--t-danger)' : 'var(--t-ink-3)' }}
                  >
                    {sec.label}
                  </span>
                  <span className="text-[11px] font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
                    {sec.rows.length}
                  </span>
                </div>

                <div style={{ borderTop: '1px solid var(--t-line)' }}>
                  {sec.rows.map((item) => {
                    const selected = item.id === selectedId;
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
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleDone(item);
                            }}
                            className="shrink-0 cursor-pointer"
                            style={{ color: 'var(--t-ink-3)' }}
                            aria-label="Mark completed"
                          >
                            <Circle size={16} strokeWidth={1.5} />
                          </button>

                          {item.isMilestone && (
                            <span
                              className="w-2 h-2 rotate-45 shrink-0"
                              style={{ backgroundColor: 'var(--t-accent)' }}
                              title="Milestone"
                            />
                          )}

                          <span className="text-[14px] leading-snug">{item.title}</span>
                        </div>

                        <div className="flex items-center gap-3 shrink-0">
                          <span
                            className="w-1.5 h-1.5 rounded-full shrink-0"
                            style={{ backgroundColor: dotColor(item.bucket) }}
                            title={item.bucket}
                          />
                          {item.subjectCode && (
                            <span
                              className="hidden sm:inline text-xs font-mono-num"
                              style={{ color: 'var(--t-ink-3)' }}
                            >
                              {item.subjectCode}
                            </span>
                          )}
                          {item.dueAt && (
                            <span
                              className="text-xs font-mono-num w-14 text-right"
                              style={{ color: sec.isOverdue ? 'var(--t-danger)' : 'var(--t-ink-3)' }}
                            >
                              {formatDueLabel(item.dueAt)}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}

          {groups.done.length > 0 && (
            <section className="space-y-1">
              <button
                type="button"
                onClick={() => setShowDone((s) => !s)}
                className="flex items-center gap-1.5 px-2 py-1 text-[11px] font-medium uppercase tracking-[0.06em] cursor-pointer"
                style={{ color: 'var(--t-ink-3)' }}
              >
                {showDone ? <ChevronDown size={13} strokeWidth={1.5} /> : <ChevronRight size={13} strokeWidth={1.5} />}
                <span>DONE ({groups.done.length})</span>
              </button>

              {showDone && (
                <div style={{ borderTop: '1px solid var(--t-line)' }}>
                  {groups.done.map((item) => (
                    <div
                      key={item.id}
                      onClick={() => onSelect(item.id)}
                      className="w-full px-2 py-2.5 flex items-center justify-between gap-4 row-hover cursor-pointer"
                      style={{ borderBottom: '1px solid var(--t-line)' }}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleDone(item);
                          }}
                          className="shrink-0 cursor-pointer"
                          style={{ color: 'var(--t-ok)' }}
                          aria-label="Reopen item"
                        >
                          <CheckCircle2 size={16} strokeWidth={1.5} />
                        </button>
                        <span
                          className="text-[14px] line-through"
                          style={{ color: 'var(--t-ink-3)' }}
                        >
                          {item.title}
                        </span>
                      </div>
                      <span className="text-xs font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
                        {formatDueLabel(item.dueAt)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
