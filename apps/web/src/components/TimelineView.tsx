import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { Bucket, Item } from '@triage/shared';

interface TimelineViewProps {
  items: Item[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onShiftDueDate: (item: Item, deltaDays: number) => void;
  onLoadSampleData?: () => void;
}

const WINDOW_START = new Date('2026-12-24T00:00:00+05:30').getTime();
const WINDOW_END = new Date('2027-01-08T23:59:59+05:30').getTime();
const WINDOW_SPAN = WINDOW_END - WINDOW_START;

function dotColor(bucket: Bucket): string {
  if (bucket === 'academic') return 'var(--t-dot-acad)';
  if (bucket === 'project') return 'var(--t-dot-eng)';
  if (bucket === 'career') return 'var(--t-dot-career)';
  return 'var(--t-dot-notice)';
}

function formatShortDate(iso: string | null): string {
  if (!iso) return 'Unscheduled';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Unscheduled';
  return d.toLocaleDateString('en-IN', { month: 'short', day: 'numeric' });
}

function computeBarGeometry(item: Item): { leftPct: number; widthPct: number } {
  const startMs = item.startAt ? new Date(item.startAt).getTime() : WINDOW_START + WINDOW_SPAN * 0.22;
  const endMs = item.dueAt ? new Date(item.dueAt).getTime() : startMs + 3 * 86_400_000;
  const clampedStart = Math.max(WINDOW_START, Math.min(WINDOW_END - 86_400_000, startMs));
  const clampedEnd = Math.max(clampedStart + 2 * 86_400_000, Math.min(WINDOW_END, endMs));

  const leftPct = Math.round(((clampedStart - WINDOW_START) / WINDOW_SPAN) * 100);
  const widthPct = Math.max(16, Math.min(100 - leftPct, Math.round(((clampedEnd - clampedStart) / WINDOW_SPAN) * 100)));
  return { leftPct, widthPct };
}

export function TimelineView({
  items,
  selectedId,
  onSelect,
  onShiftDueDate,
  onLoadSampleData,
}: TimelineViewProps) {
  const visibleItems = items.filter((i) => !i.deletedAt && i.status !== 'archived');

  return (
    <div className="px-6 py-4 space-y-5 [--tl-col:180px] lg:[--tl-col:240px]">
      <div
        className="flex items-center text-xs font-mono-num pb-3"
        style={{ borderBottom: '1px solid var(--t-line)', color: 'var(--t-ink-3)' }}
      >
        <div className="w-[var(--tl-col)] shrink-0">Item</div>
        <div className="flex-1 grid grid-cols-5 gap-1">
          <span className="whitespace-nowrap">Dec 24</span>
          <span className="whitespace-nowrap" style={{ color: 'var(--t-accent-text)' }}>Dec 28</span>
          <span className="whitespace-nowrap">Jan 1</span>
          <span className="whitespace-nowrap">Jan 4</span>
          <span className="text-right whitespace-nowrap">Jan 8</span>
        </div>
      </div>

      {visibleItems.length === 0 ? (
        <div className="py-12 text-center text-sm space-y-4" style={{ color: 'var(--t-ink-3)' }}>
          <p className="m-0">
            No scheduled items in this bucket yet. Capture an item to place it on the timeline.
          </p>
          {onLoadSampleData && (
            <button
              type="button"
              onClick={onLoadSampleData}
              className="h-8 px-3.5 rounded-[8px] text-xs font-medium cursor-pointer"
              style={{
                backgroundColor: 'var(--t-accent-soft)',
                border: '1px solid var(--t-accent-border)',
                color: 'var(--t-accent-text)',
              }}
            >
              Load sample data
            </button>
          )}
        </div>
      ) : (
        <div className="relative">
          {/* Today vertical indicator line */}
          <div
            className="pointer-events-none absolute top-0 bottom-0"
            style={{
              left: 'calc(var(--tl-col) + 20%)',
              width: '1px',
              backgroundColor: 'var(--t-accent)',
              opacity: 0.75,
            }}
          />

          <div>
            {visibleItems.map((item) => {
              const selected = item.id === selectedId;
              const { leftPct, widthPct } = computeBarGeometry(item);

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
                  className="group w-full py-3 px-2 -mx-2 rounded-[8px] flex items-center text-left ease-triage transition-colors cursor-pointer"
                  style={{
                    borderBottom: '1px solid var(--t-line)',
                    backgroundColor: selected ? 'var(--t-row-active)' : 'transparent',
                    boxShadow: selected ? 'var(--t-specular)' : 'none',
                  }}
                >
                  <div className="w-[var(--tl-col)] shrink-0 pr-4 min-w-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-1.5 h-1.5 rounded-full shrink-0"
                        style={{ background: dotColor(item.bucket) }}
                      />
                      <span className="text-[13px] font-medium truncate">{item.title}</span>
                    </div>
                    <div
                      className="text-xs font-mono-num pl-3.5 mt-0.5 truncate"
                      style={{ color: 'var(--t-ink-3)' }}
                    >
                      {item.kind.replace('_', ' ')} · {formatShortDate(item.dueAt)}
                    </div>
                  </div>

                  <div className="flex-1 relative h-7 flex items-center">
                    <div
                      className="absolute h-6 rounded-[5px] flex items-center justify-between gap-1 px-2 text-xs truncate"
                      style={{
                        left: `${leftPct}%`,
                        width: `${widthPct}%`,
                        backgroundColor: selected ? 'var(--t-accent-soft)' : 'var(--t-surface)',
                        border: `1px solid ${selected ? 'var(--t-accent-border)' : 'var(--t-line-strong)'}`,
                        borderLeft: `2px solid ${selected ? 'var(--t-accent)' : dotColor(item.bucket)}`,
                        boxShadow: 'var(--t-specular)',
                      }}
                    >
                      <span className="flex items-center gap-1.5 min-w-0">
                        {item.isMilestone && (
                          <span
                            className="w-2 h-2 rotate-45 inline-block shrink-0"
                            style={{ background: 'var(--t-accent)' }}
                          />
                        )}
                        <span className="truncate">{item.status.replace('_', ' ')}</span>
                      </span>

                      <span className="hidden group-hover:flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onShiftDueDate(item, -1);
                          }}
                          className="p-0.5 rounded hover:bg-white/10"
                          title="Shift 1 day earlier"
                          aria-label="Shift 1 day earlier"
                        >
                          <ChevronLeft size={12} strokeWidth={1.5} />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onShiftDueDate(item, 1);
                          }}
                          className="p-0.5 rounded hover:bg-white/10"
                          title="Shift 1 day later"
                          aria-label="Shift 1 day later"
                        >
                          <ChevronRight size={12} strokeWidth={1.5} />
                        </button>
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
