import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { CheckCircle2, ChevronRight, Circle, Plus } from 'lucide-react';
import type { Bucket, Item } from '@triage/shared';
import { LIST_EXIT, SNAP_SPRING, TRIAGE_EASE } from '../lib/motion.ts';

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

function getTimeGreeting(hour: number): string {
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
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

  const now = new Date();
  const greeting = getTimeGreeting(now.getHours());

  const groups = useMemo(() => {
    const todayStart = startOfDayMs(new Date());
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

  const orderedOpen = useMemo(
    () => [...groups.overdue, ...groups.today, ...groups.thisWeek, ...groups.later],
    [groups]
  );

  // J / K / X keyboard navigation chords
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey || orderedOpen.length === 0) return;

      const idx = orderedOpen.findIndex((i) => i.id === selectedId);
      if (e.key === 'j') {
        e.preventDefault();
        const next = orderedOpen[Math.min(orderedOpen.length - 1, idx + 1)] ?? orderedOpen[0];
        if (next) onSelect(next.id);
      } else if (e.key === 'k') {
        e.preventDefault();
        const prev = orderedOpen[Math.max(0, idx - 1)] ?? orderedOpen[0];
        if (prev) onSelect(prev.id);
      } else if (e.key === 'x' && idx >= 0 && orderedOpen[idx]) {
        e.preventDefault();
        onToggleDone(orderedOpen[idx]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [orderedOpen, selectedId, onSelect, onToggleDone]);

  const handleQuickSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = quickTitle.trim();
    if (!cleaned) return;
    onQuickAdd(cleaned);
    setQuickTitle('');
  };

  const activeSections: Array<{ key: string; label: string; rows: Item[]; isOverdue?: boolean }> = [
    { key: 'overdue', label: 'Overdue', rows: groups.overdue, isOverdue: true },
    { key: 'today', label: 'Today', rows: groups.today },
    { key: 'week', label: 'This week', rows: groups.thisWeek },
    { key: 'later', label: 'Later', rows: groups.later },
  ];

  const summaryParts: string[] = [];
  if (groups.today.length > 0) summaryParts.push(`${groups.today.length} due today`);
  if (groups.overdue.length > 0) summaryParts.push(`${groups.overdue.length} overdue`);
  if (groups.thisWeek.length > 0) summaryParts.push(`${groups.thisWeek.length} this week`);

  return (
    <div className="max-w-[920px] mx-auto px-5 md:px-8 py-7 space-y-7">
      {/* Editorial calm greeting + concise summary */}
      <div className="space-y-1">
        <h2 className="text-[22px] font-semibold tracking-[-0.02em] m-0">
          {greeting}, Tanmay
        </h2>
        <p className="text-[13px] m-0" style={{ color: 'var(--t-ink-3)' }}>
          {summaryParts.length > 0
            ? summaryParts.join(' · ')
            : 'Clear schedule ahead. Add a task below or press Ctrl K to jump anywhere.'}
        </p>
      </div>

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
          placeholder="Add a task, deadline, or reminder…"
          className="flex-1 bg-transparent text-[14px]"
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

      {orderedOpen.length === 0 && groups.done.length === 0 ? (
        <div className="py-14 text-center space-y-1.5">
          <div className="text-sm font-medium">Nothing on your plate</div>
          <p className="text-xs m-0" style={{ color: 'var(--t-ink-3)' }}>
            Type above and press Enter to add your first item.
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
                    className="text-xs font-medium tracking-[-0.01em]"
                    style={{ color: sec.isOverdue ? 'var(--t-danger)' : 'var(--t-ink-3)' }}
                  >
                    {sec.label}
                  </span>
                  <span className="text-xs font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
                    {sec.rows.length}
                  </span>
                </div>

                <div style={{ borderTop: '1px solid var(--t-line)' }}>
                  <AnimatePresence mode="popLayout" initial={false}>
                    {sec.rows.map((item) => {
                      const selected = item.id === selectedId;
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
                          className="w-full px-2.5 py-3 flex items-center justify-between gap-4 text-left row-hover cursor-pointer"
                          style={{
                            borderBottom: '1px solid var(--t-line)',
                            backgroundColor: selected ? 'var(--t-active)' : 'transparent',
                            borderLeft: selected
                              ? `2px solid ${dotColor(item.bucket)}`
                              : '2px solid transparent',
                          }}
                        >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleDone(item);
                            }}
                            className="shrink-0 flex items-center justify-center cursor-pointer"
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
                        </motion.div>
                      );
                    })}
                  </AnimatePresence>
                </div>
              </section>
            );
          })}

          {groups.done.length > 0 && (
            <section className="space-y-1">
              <button
                type="button"
                onClick={() => setShowDone((s) => !s)}
                className="flex items-center gap-1.5 px-2 py-1 text-xs font-medium cursor-pointer"
                style={{ color: 'var(--t-ink-3)' }}
              >
                <motion.span
                  animate={{ rotate: showDone ? 90 : 0 }}
                  transition={{ duration: 0.14, ease: TRIAGE_EASE }}
                  className="inline-flex"
                >
                  <ChevronRight size={13} strokeWidth={1.5} />
                </motion.span>
                <span>Done ({groups.done.length})</span>
              </button>

              <AnimatePresence initial={false}>
                {showDone && (
                  <motion.div
                    initial={{ opacity: 0, y: -4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.15, ease: TRIAGE_EASE }}
                    style={{ borderTop: '1px solid var(--t-line)' }}
                  >
                    <AnimatePresence mode="popLayout" initial={false}>
                      {groups.done.map((item) => (
                        <motion.div
                          key={item.id}
                          layout
                          initial={{ opacity: 0, y: -4 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={LIST_EXIT}
                          transition={SNAP_SPRING}
                          onClick={() => onSelect(item.id)}
                          className="w-full px-2.5 py-2.5 flex items-center justify-between gap-4 row-hover cursor-pointer"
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
                            <span className="text-[14px] line-through" style={{ color: 'var(--t-ink-3)' }}>
                              {item.title}
                            </span>
                          </div>
                          <span className="text-xs font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
                            {formatDueLabel(item.dueAt)}
                          </span>
                        </motion.div>
                      ))}
                    </AnimatePresence>
                  </motion.div>
                )}
              </AnimatePresence>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
