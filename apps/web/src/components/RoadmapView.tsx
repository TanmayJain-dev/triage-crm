import { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowRight,
  ArrowUpDown,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  Search,
} from 'lucide-react';
import type { Bucket, Item, ItemStatus } from '@triage/shared';
import { SNAP_SPRING, VIEW_TRANSITION } from '../lib/motion.ts';

type RoadmapTab = 'timeline' | 'kanban' | 'table';
type ZoomMode = '2w' | '1m';
type SortField = 'dueAt' | 'priority' | 'updatedAt';

interface RoadmapViewProps {
  items: Item[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onShiftDueDate: (item: Item, deltaDays: number) => void;
  onUpdateStatus: (item: Item, status: ItemStatus) => void;
}

const KANBAN_COLUMNS: Array<{ id: ItemStatus; label: string }> = [
  { id: 'inbox', label: 'Inbox' },
  { id: 'todo', label: 'Todo' },
  { id: 'in_progress', label: 'In progress' },
  { id: 'waiting', label: 'Waiting' },
  { id: 'done', label: 'Done' },
];

function dotColor(bucket: Bucket): string {
  if (bucket === 'academic') return 'var(--t-dot-acad)';
  if (bucket === 'project') return 'var(--t-dot-eng)';
  if (bucket === 'career') return 'var(--t-dot-career)';
  return 'var(--t-dot-notice)';
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 86_400_000);
}

function priorityLabel(priority: number): string {
  if (priority >= 3) return 'High';
  if (priority === 2) return 'Normal';
  if (priority === 1) return 'Low';
  return 'Backlog';
}

function formatShortDate(date: Date | string | null): string {
  if (!date) return '—';
  const d = typeof date === 'string' ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', { month: 'short', day: 'numeric' });
}

export function RoadmapView({
  items,
  selectedId,
  onSelect,
  onShiftDueDate,
  onUpdateStatus,
}: RoadmapViewProps) {
  const [tab, setTab] = useState<RoadmapTab>('timeline');
  const [zoom, setZoom] = useState<ZoomMode>('2w');
  const [anchorDate, setAnchorDate] = useState<Date>(() => startOfDay(new Date()));
  const [search, setSearch] = useState('');
  const [sortField, setSortField] = useState<SortField>('dueAt');
  const [sortAsc, setSortAsc] = useState(true);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragOverCol, setDragOverCol] = useState<ItemStatus | null>(null);

  const activeItems = useMemo(
    () => items.filter((i) => !i.deletedAt && i.status !== 'archived'),
    [items]
  );

  const spanDays = zoom === '2w' ? 14 : 30;
  const halfDays = Math.floor(spanDays / 2);
  const windowStart = useMemo(() => addDays(anchorDate, -Math.floor(halfDays / 2)), [anchorDate, halfDays]);
  const windowEnd = useMemo(() => addDays(windowStart, spanDays), [windowStart, spanDays]);
  const windowSpanMs = windowEnd.getTime() - windowStart.getTime();

  const todayMs = startOfDay(new Date()).getTime();
  const todayPct = ((todayMs - windowStart.getTime()) / windowSpanMs) * 100;
  const showTodayLine = todayPct >= 0 && todayPct <= 100;

  const tickDates = useMemo(() => {
    const count = 5;
    const step = spanDays / (count - 1);
    return Array.from({ length: count }, (_, idx) => addDays(windowStart, Math.round(idx * step)));
  }, [windowStart, spanDays]);

  const tableRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = activeItems.filter(
      (i) =>
        !q ||
        i.title.toLowerCase().includes(q) ||
        (i.subjectCode ?? '').toLowerCase().includes(q) ||
        i.bucket.toLowerCase().includes(q)
    );
    return [...filtered].sort((a, b) => {
      let cmp = 0;
      if (sortField === 'priority') {
        cmp = b.priority - a.priority;
      } else if (sortField === 'updatedAt') {
        cmp = new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
      } else {
        const ta = a.dueAt ? new Date(a.dueAt).getTime() : Number.MAX_SAFE_INTEGER;
        const tb = b.dueAt ? new Date(b.dueAt).getTime() : Number.MAX_SAFE_INTEGER;
        cmp = ta - tb;
      }
      return sortAsc ? cmp : -cmp;
    });
  }, [activeItems, search, sortField, sortAsc]);

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortAsc((s) => !s);
    } else {
      setSortField(field);
      setSortAsc(true);
    }
  };

  return (
    <div className="px-5 md:px-8 py-4 space-y-5">
      <div
        className="flex flex-wrap items-center justify-between gap-3 pb-2"
        style={{ borderBottom: '1px solid var(--t-line)' }}
      >
        <div className="flex items-center gap-5 text-xs">
          {(['timeline', 'kanban', 'table'] as RoadmapTab[]).map((t) => {
            const active = tab === t;
            return (
              <button
                key={t}
                type="button"
                onClick={() => setTab(t)}
                className="relative pb-2 capitalize cursor-pointer"
                style={{
                  color: active ? 'var(--t-ink-1)' : 'var(--t-ink-3)',
                  fontWeight: active ? 500 : 400,
                }}
              >
                {t}
                {active && (
                  <motion.span
                    layoutId="roadmap-tab-underline"
                    className="absolute left-0 right-0 -bottom-[9px] h-[2px]"
                    style={{ backgroundColor: 'var(--t-ink-1)' }}
                    transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                  />
                )}
              </button>
            );
          })}
        </div>

        {tab === 'timeline' && (
          <div className="flex items-center gap-1.5 text-xs font-mono-num">
            <button
              type="button"
              onClick={() => setAnchorDate((d) => addDays(d, zoom === '2w' ? -7 : -14))}
              className="h-7 px-2 rounded-[6px] flex items-center gap-1 row-hover cursor-pointer"
              style={{ color: 'var(--t-ink-2)' }}
            >
              <ChevronLeft size={13} strokeWidth={1.5} />
              <span>Prev</span>
            </button>
            <button
              type="button"
              onClick={() => setAnchorDate(startOfDay(new Date()))}
              className="h-7 px-2.5 rounded-[6px] row-hover cursor-pointer"
              style={{ color: 'var(--t-ink-1)', backgroundColor: 'var(--t-surface)' }}
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => setAnchorDate((d) => addDays(d, zoom === '2w' ? 7 : 14))}
              className="h-7 px-2 rounded-[6px] flex items-center gap-1 row-hover cursor-pointer"
              style={{ color: 'var(--t-ink-2)' }}
            >
              <span>Next</span>
              <ChevronRight size={13} strokeWidth={1.5} />
            </button>
            <span className="mx-1" style={{ color: 'var(--t-line-strong)' }}>
              |
            </span>
            {(['2w', '1m'] as ZoomMode[]).map((z) => (
              <button
                key={z}
                type="button"
                onClick={() => setZoom(z)}
                className="h-7 px-2 rounded-[6px] uppercase cursor-pointer"
                style={{
                  backgroundColor: zoom === z ? 'var(--t-active)' : 'transparent',
                  color: zoom === z ? 'var(--t-ink-1)' : 'var(--t-ink-3)',
                }}
              >
                {z}
              </button>
            ))}
          </div>
        )}

        {tab === 'table' && (
          <div
            className="h-7 px-2.5 rounded-[6px] flex items-center gap-2 text-xs"
            style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-2)' }}
          >
            <Search size={13} strokeWidth={1.5} style={{ color: 'var(--t-ink-3)' }} />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter items..."
              className="bg-transparent w-36"
              style={{ color: 'var(--t-ink-1)' }}
            />
          </div>
        )}
      </div>

      <AnimatePresence mode="wait" initial={false}>
      {/* TIMELINE */}
      {tab === 'timeline' && (
        <motion.div
          key="roadmap-timeline"
          initial={{ opacity: 0, y: 5 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={VIEW_TRANSITION}
          className="space-y-3 overflow-x-auto subtle-scroll"
        >
          <div className="min-w-[680px]">
            <div
              className="flex items-center text-xs font-mono-num pb-2.5"
              style={{ borderBottom: '1px solid var(--t-line)', color: 'var(--t-ink-3)' }}
            >
              <div className="w-[260px] shrink-0">Item</div>
              <div className="flex-1 grid grid-cols-5">
                {tickDates.map((d, i) => (
                  <span key={i} className={i === 4 ? 'text-right' : ''}>
                    {formatShortDate(d)}
                  </span>
                ))}
              </div>
            </div>

            {activeItems.length === 0 ? (
              <div className="py-12 text-center text-xs" style={{ color: 'var(--t-ink-3)' }}>
                No scheduled items yet. Add a due date to plot items on the timeline.
              </div>
            ) : (
              <div className="relative">
                {/* Subtle vertical gridlines */}
                {[20, 40, 60, 80].map((pct) => (
                  <div
                    key={pct}
                    className="pointer-events-none absolute top-0 bottom-0"
                    style={{
                      left: `calc(260px + (100% - 260px) * ${pct / 100})`,
                      width: '1px',
                      backgroundColor: 'var(--t-line)',
                      opacity: 0.5,
                    }}
                  />
                ))}

                {showTodayLine && (
                  <div
                    className="pointer-events-none absolute top-0 bottom-0 z-10"
                    style={{
                      left: `calc(260px + (100% - 260px) * ${todayPct / 100})`,
                      width: '1px',
                      backgroundColor: 'var(--t-accent)',
                    }}
                  />
                )}

                {activeItems.map((item) => {
                  const selected = item.id === selectedId;
                  const endMs = item.dueAt
                    ? new Date(item.dueAt).getTime()
                    : todayMs + 2 * 86_400_000;
                  const startMs = item.startAt
                    ? new Date(item.startAt).getTime()
                    : endMs - 2 * 86_400_000;
                  const clampedStart = Math.max(windowStart.getTime(), Math.min(windowEnd.getTime() - 86_400_000, startMs));
                  const clampedEnd = Math.max(clampedStart + 86_400_000, Math.min(windowEnd.getTime(), endMs));
                  const leftPct = ((clampedStart - windowStart.getTime()) / windowSpanMs) * 100;
                  const widthPct = Math.max(
                    12,
                    Math.min(100 - leftPct, ((clampedEnd - clampedStart) / windowSpanMs) * 100)
                  );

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
                      className="group w-full py-2.5 px-2 -mx-2 flex items-center text-left row-hover cursor-pointer"
                      style={{
                        borderBottom: '1px solid var(--t-line)',
                        backgroundColor: selected ? 'var(--t-active)' : 'transparent',
                      }}
                    >
                      <div className="w-[260px] shrink-0 pr-4 min-w-0">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-1.5 h-1.5 rounded-full shrink-0"
                            style={{ backgroundColor: dotColor(item.bucket) }}
                          />
                          <span className="text-[13px] font-medium truncate">{item.title}</span>
                        </div>
                        <div
                          className="text-[11px] font-mono-num pl-3.5 mt-0.5"
                          style={{ color: 'var(--t-ink-3)' }}
                        >
                          {formatShortDate(item.dueAt)}
                        </div>
                      </div>

                      <div className="flex-1 relative h-7 flex items-center">
                        <div
                          className="absolute h-6 rounded-[5px] flex items-center gap-1.5 px-2 text-xs overflow-hidden"
                          style={{
                            left: `${leftPct}%`,
                            width: `${widthPct}%`,
                            backgroundColor: selected ? 'var(--t-active)' : 'var(--t-surface)',
                            border: '1px solid var(--t-line)',
                            borderLeft: `2px solid ${dotColor(item.bucket)}`,
                          }}
                        >
                          {item.isMilestone && (
                            <span
                              className="w-2 h-2 rotate-45 inline-block shrink-0"
                              style={{ backgroundColor: 'var(--t-accent)' }}
                            />
                          )}
                          <span className="truncate" style={{ color: 'var(--t-ink-2)' }}>
                            {item.status.replace('_', ' ')}
                          </span>
                        </div>

                        {/* Floating nudge toolbar anchored cleanly on row right so narrow pills never clip buttons */}
                        <span
                          className="hidden group-hover:flex group-focus-within:flex items-center gap-0.5 font-mono-num text-[10px] rounded-[5px] px-1 py-0.5 absolute right-1 z-20"
                          style={{
                            backgroundColor: 'var(--t-elevated)',
                            border: '1px solid var(--t-line-strong)',
                            boxShadow: 'var(--t-shadow-modal)',
                          }}
                        >
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onShiftDueDate(item, -7);
                            }}
                            className="px-1.5 py-0.5 rounded row-hover cursor-pointer"
                            aria-label="Shift due date back 1 week"
                          >
                            -1w
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onShiftDueDate(item, -1);
                            }}
                            className="px-1.5 py-0.5 rounded row-hover cursor-pointer"
                            aria-label="Shift due date back 1 day"
                          >
                            -1d
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onShiftDueDate(item, 1);
                            }}
                            className="px-1.5 py-0.5 rounded row-hover cursor-pointer"
                            aria-label="Shift due date forward 1 day"
                          >
                            +1d
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onShiftDueDate(item, 7);
                            }}
                            className="px-1.5 py-0.5 rounded row-hover cursor-pointer"
                            aria-label="Shift due date forward 1 week"
                          >
                            +1w
                          </button>
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </motion.div>
      )}

      {/* KANBAN */}
      {tab === 'kanban' && (
        <motion.div
          key="roadmap-kanban"
          initial={{ opacity: 0, y: 5 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={VIEW_TRANSITION}
          className="overflow-x-auto subtle-scroll pb-1"
        >
          <div className="grid grid-cols-1 md:grid-cols-5 gap-3 min-w-0 md:min-w-[920px]">
            {KANBAN_COLUMNS.map((col) => {
              const colItems = activeItems.filter((i) =>
                col.id === 'todo' ? i.status === 'todo' || i.status === 'backlog' : i.status === col.id
              );
            const isOver = dragOverCol === col.id;
            return (
              <div
                key={col.id}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOverCol(col.id);
                }}
                onDragLeave={() => setDragOverCol((prev) => (prev === col.id ? null : prev))}
                onDrop={() => {
                  if (draggedId) {
                    const target = activeItems.find((i) => i.id === draggedId);
                    if (target && target.status !== col.id) {
                      onUpdateStatus(target, col.id);
                    }
                  }
                  setDraggedId(null);
                  setDragOverCol(null);
                }}
                className="rounded-[8px] p-2.5 space-y-2 min-h-[260px] ease-triage transition-colors"
                style={{
                  backgroundColor: 'var(--t-surface)',
                  outline: isOver ? '1.5px solid var(--t-accent)' : '1px solid transparent',
                }}
              >
                <div className="flex items-center justify-between px-1 pb-1">
                  <span className="text-xs font-medium" style={{ color: 'var(--t-ink-2)' }}>
                    {col.label}
                  </span>
                  <span className="text-[11px] font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
                    {colItems.length}
                  </span>
                </div>

                {colItems.length === 0 ? (
                  <div className="py-8 text-center text-[11px]" style={{ color: 'var(--t-ink-3)' }}>
                    {col.id === 'done' ? 'Completed items appear here' : 'Empty'}
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {colItems.map((item) => (
                      <motion.div
                        key={item.id}
                        layout
                        transition={SNAP_SPRING}
                        draggable
                        onDragStart={() => setDraggedId(item.id)}
                        onDragEnd={() => {
                          setDraggedId(null);
                          setDragOverCol(null);
                        }}
                        onClick={() => onSelect(item.id)}
                        className="group rounded-[6px] p-2.5 space-y-2 cursor-pointer row-hover specular-top"
                        style={{
                          backgroundColor:
                            item.id === selectedId ? 'var(--t-active)' : 'var(--t-elevated)',
                          border: '1px solid var(--t-line)',
                        }}
                      >
                        <div className="text-[13px] leading-snug">{item.title}</div>
                        <div className="flex items-center justify-between gap-2 text-[11px] font-mono-num">
                          <span className="flex items-center gap-1.5" style={{ color: 'var(--t-ink-3)' }}>
                            <span
                              className="w-1.5 h-1.5 rounded-full"
                              style={{ backgroundColor: dotColor(item.bucket) }}
                            />
                            <span>{formatShortDate(item.dueAt)}</span>
                            {item.status === 'backlog' && (
                              <span className="ml-1 opacity-75">backlog</span>
                            )}
                          </span>

                          {col.id !== 'done' && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                const nextIdx = Math.min(
                                  KANBAN_COLUMNS.length - 1,
                                  KANBAN_COLUMNS.findIndex((c) => c.id === col.id) + 1
                                );
                                const nextCol = KANBAN_COLUMNS[nextIdx];
                                if (nextCol) onUpdateStatus(item, nextCol.id);
                              }}
                              className="opacity-75 md:opacity-0 md:group-hover:opacity-100 focus:opacity-100 px-1.5 py-0.5 rounded row-hover flex items-center gap-0.5 cursor-pointer"
                              style={{ color: 'var(--t-ink-2)' }}
                              title="Move to next stage"
                              aria-label="Move to next stage"
                            >
                              <ArrowRight size={11} strokeWidth={1.5} />
                            </button>
                          )}
                        </div>
                      </motion.div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
          </div>
        </motion.div>
      )}

      {/* TABLE */}
      {tab === 'table' && (
        <motion.div
          key="roadmap-table"
          initial={{ opacity: 0, y: 5 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={VIEW_TRANSITION}
          className="overflow-x-auto subtle-scroll"
        >
          <div className="min-w-[640px]" style={{ borderTop: '1px solid var(--t-line)' }}>
            <div
              className="grid grid-cols-12 py-2 px-2 text-xs font-medium"
              style={{ borderBottom: '1px solid var(--t-line)', color: 'var(--t-ink-3)' }}
            >
              <span className="col-span-5">Title</span>
              <span className="col-span-2">Status</span>
              <span className="col-span-2">Bucket</span>
              <button
                type="button"
                onClick={() => toggleSort('priority')}
                className="col-span-1 flex items-center gap-1 text-left cursor-pointer"
              >
                <span>Priority</span>
                <ArrowUpDown size={11} strokeWidth={1.5} />
              </button>
              <button
                type="button"
                onClick={() => toggleSort('dueAt')}
                className="col-span-2 flex items-center justify-end gap-1 cursor-pointer"
              >
                <span>Due</span>
                <ArrowUpDown size={11} strokeWidth={1.5} />
              </button>
            </div>

            {tableRows.map((item) => {
              const isDone = item.status === 'done';
              return (
                <div
                  key={item.id}
                  onClick={() => onSelect(item.id)}
                  className="grid grid-cols-12 py-2.5 px-2 text-[13px] items-center row-hover cursor-pointer"
                  style={{
                    borderBottom: '1px solid var(--t-line)',
                    backgroundColor: item.id === selectedId ? 'var(--t-active)' : 'transparent',
                  }}
                >
                  <div className="col-span-5 flex items-center gap-2.5 pr-3 min-w-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onUpdateStatus(item, isDone ? 'todo' : 'done');
                      }}
                      className="shrink-0 cursor-pointer"
                      style={{ color: isDone ? 'var(--t-ok)' : 'var(--t-ink-3)' }}
                      aria-label={isDone ? 'Mark as incomplete' : 'Mark as complete'}
                    >
                      {isDone ? (
                        <CheckCircle2 size={15} strokeWidth={1.5} />
                      ) : (
                        <Circle size={15} strokeWidth={1.5} />
                      )}
                    </button>
                    <span
                      className={isDone ? 'truncate line-through' : 'truncate'}
                      style={{ color: isDone ? 'var(--t-ink-3)' : 'var(--t-ink-1)' }}
                    >
                      {item.title}
                    </span>
                  </div>
                  <span className="col-span-2 text-xs font-mono-num" style={{ color: 'var(--t-ink-2)' }}>
                    {item.status.replace('_', ' ')}
                  </span>
                  <span className="col-span-2 text-xs capitalize flex items-center gap-1.5" style={{ color: 'var(--t-ink-2)' }}>
                    <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: dotColor(item.bucket) }} />
                    {item.bucket}
                  </span>
                  <span className="col-span-1 text-xs" style={{ color: item.priority >= 3 ? 'var(--t-accent)' : 'var(--t-ink-3)' }}>
                    {priorityLabel(item.priority)}
                  </span>
                  <span className="col-span-2 text-xs font-mono-num text-right" style={{ color: 'var(--t-ink-3)' }}>
                    {formatShortDate(item.dueAt)}
                  </span>
                </div>
              );
            })}
          </div>
        </motion.div>
      )}
      </AnimatePresence>
    </div>
  );
}
