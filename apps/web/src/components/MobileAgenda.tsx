import { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { CheckCircle2, Circle } from 'lucide-react';
import { toLocalDateIso } from '@triage/shared';
import type { Item } from '@triage/shared';
import { SNAP_SPRING } from '../lib/motion.ts';

interface MobileAgendaProps {
  items: Item[];
  unsyncedCount: number;
  onToggleDone: (item: Item) => void;
  onSelectItem: (id: string) => void;
}

export function MobileAgenda({
  items,
  unsyncedCount,
  onToggleDone,
  onSelectItem,
}: MobileAgendaProps) {
  const [dayOffset, setDayOffset] = useState(0);

  const weekStrip = useMemo(() => {
    const base = new Date();
    const start = new Date(base.getFullYear(), base.getMonth(), base.getDate());
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(start.getTime() + i * 86_400_000);
      const iso = toLocalDateIso(d);
      return {
        offset: i,
        iso,
        weekday: d.toLocaleDateString('en-IN', { weekday: 'narrow' }),
        dateNum: d.getDate(),
        fullLabel: d.toLocaleDateString('en-IN', { month: 'short', day: 'numeric', weekday: 'long' }),
      };
    });
  }, []);

  const activeItems = useMemo(
    () => items.filter((i) => !i.deletedAt && i.status !== 'archived' && i.status !== 'done'),
    [items]
  );

  // Map YYYY-MM-DD -> count of items due that day for workload dots
  const dueCountsByDay = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of activeItems) {
      if (!item.dueAt) continue;
      const dayKey = toLocalDateIso(new Date(item.dueAt));
      map.set(dayKey, (map.get(dayKey) ?? 0) + 1);
    }
    return map;
  }, [activeItems]);

  const activeDay = weekStrip[dayOffset] ?? weekStrip[0]!;
  const todayIso = weekStrip[0]!.iso;

  const { dayItems, unscheduledItems } = useMemo(() => {
    const forDay: Item[] = [];
    const unscheduled: Item[] = [];
    for (const item of activeItems) {
      if (!item.dueAt) {
        if (dayOffset === 0) unscheduled.push(item);
        continue;
      }
      const itemDay = toLocalDateIso(new Date(item.dueAt));
      if (itemDay === activeDay.iso) {
        forDay.push(item);
      } else if (dayOffset === 0 && itemDay < todayIso) {
        // Show overdue items on Today tab
        forDay.push(item);
      }
    }
    return { dayItems: forDay, unscheduledItems: unscheduled };
  }, [activeItems, activeDay.iso, dayOffset, todayIso]);

  return (
    <div className="flex flex-col h-full w-full">
      <header
        className="px-5 pt-4 pb-3 flex items-end justify-between"
        style={{ borderBottom: '1px solid var(--t-line)' }}
      >
        <div>
          <div className="text-xs font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
            {activeDay.fullLabel}
          </div>
          <h2 className="text-[20px] font-semibold tracking-[-0.02em] mt-0.5 m-0">
            {dayOffset === 0 ? 'Today' : activeDay.fullLabel.split(',')[0]}
          </h2>
        </div>
        <div className="text-xs font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
          {unsyncedCount > 0 ? `${unsyncedCount} pending` : `${dayItems.length} due`}
        </div>
      </header>

      {/* Interactive 7-day strip with 44x44px tap targets and workload dots */}
      <div
        className="px-3 py-2 flex items-center justify-between text-xs font-mono-num"
        style={{ borderBottom: '1px solid var(--t-line)' }}
      >
        {weekStrip.map((d) => {
          const active = d.offset === dayOffset;
          const count = dueCountsByDay.get(d.iso) ?? 0;
          return (
            <button
              key={d.iso}
              type="button"
              onClick={() => setDayOffset(d.offset)}
              className="relative min-w-[44px] min-h-[44px] flex flex-col items-center justify-center gap-0.5 rounded-[8px] cursor-pointer"
              style={{
                color: active ? 'var(--t-ink-1)' : 'var(--t-ink-3)',
                fontWeight: active ? 500 : 400,
              }}
            >
              {active && (
                <motion.span
                  layoutId="mobile-day-pill"
                  transition={SNAP_SPRING}
                  className="absolute inset-0 rounded-[8px]"
                  style={{ backgroundColor: 'var(--t-active)' }}
                />
              )}
              <span className="relative z-10 text-[11px]">{d.weekday}</span>
              <span className="relative z-10">{d.dateNum}</span>
              <span
                className="relative z-10 w-1 h-1 rounded-full"
                style={{
                  backgroundColor: count > 0 ? 'var(--t-accent)' : 'transparent',
                }}
              />
            </button>
          );
        })}
      </div>

      {/* Filtered Day Agenda */}
      <div className="flex-1 overflow-y-auto subtle-scroll px-5 py-4 space-y-6 pb-8">
        <section className="space-y-1">
          <div className="text-xs font-medium pb-1" style={{ color: 'var(--t-ink-3)' }}>
            {dayOffset === 0 ? 'Due today & overdue' : 'Scheduled'}
          </div>
          {dayItems.length === 0 ? (
            <div className="py-8 text-xs" style={{ color: 'var(--t-ink-3)' }}>
              Nothing scheduled for this day.
            </div>
          ) : (
            <div>
              {dayItems.map((item) => (
                <div
                  key={item.id}
                  onClick={() => onSelectItem(item.id)}
                  className="py-3 flex items-start gap-3"
                  style={{ borderTop: '1px solid var(--t-line)' }}
                >
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleDone(item);
                    }}
                    className="min-w-[28px] min-h-[28px] -ml-1 flex items-center justify-center shrink-0"
                    style={{ color: 'var(--t-ink-3)' }}
                    aria-label="Complete item"
                  >
                    {item.status === 'done' ? (
                      <CheckCircle2 size={18} strokeWidth={1.5} style={{ color: 'var(--t-ok)' }} />
                    ) : (
                      <Circle size={18} strokeWidth={1.5} />
                    )}
                  </button>
                  <div className="min-w-0 flex-1 pt-0.5">
                    <div className="text-[14px] leading-snug">{item.title}</div>
                    <div className="text-[11px] font-mono-num mt-0.5" style={{ color: 'var(--t-ink-3)' }}>
                      {item.bucket} · {item.status.replace('_', ' ')}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {unscheduledItems.length > 0 && (
          <section className="space-y-1">
            <div className="text-xs font-medium pb-1" style={{ color: 'var(--t-ink-3)' }}>
              Unscheduled
            </div>
            {unscheduledItems.map((item) => (
              <div
                key={item.id}
                onClick={() => onSelectItem(item.id)}
                className="py-3 flex items-start gap-3"
                style={{ borderTop: '1px solid var(--t-line)' }}
              >
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleDone(item);
                  }}
                  className="min-w-[28px] min-h-[28px] -ml-1 flex items-center justify-center shrink-0"
                  style={{ color: 'var(--t-ink-3)' }}
                  aria-label="Complete item"
                >
                  <Circle size={18} strokeWidth={1.5} />
                </button>
                <div className="text-[14px] pt-0.5">{item.title}</div>
              </div>
            ))}
          </section>
        )}
      </div>
    </div>
  );
}
