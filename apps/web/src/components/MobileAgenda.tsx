import { useState } from 'react';
import {
  CheckCircle2,
  Circle,
  FileText,
  Inbox,
  LayoutGrid,
  ListTree,
  Plus,
} from 'lucide-react';
import type { Item } from '@triage/shared';
import type { NavView } from './Sidebar.tsx';

interface MobileAgendaProps {
  items: Item[];
  view: NavView;
  unsyncedCount: number;
  onChangeView: (view: NavView) => void;
  onToggleDone: (item: Item) => void;
  onSelectItem: (id: string) => void;
  onOpenCapture: () => void;
  onOpenSettings: () => void;
}

const WEEK_STRIP = [
  { day: 'M', date: '28', active: true },
  { day: 'T', date: '29', active: false },
  { day: 'W', date: '30', active: false },
  { day: 'T', date: '31', active: false },
  { day: 'F', date: '1', active: false },
  { day: 'S', date: '2', active: false },
  { day: 'S', date: '3', active: false },
];

export function MobileAgenda({
  items,
  view,
  unsyncedCount,
  onChangeView,
  onToggleDone,
  onSelectItem,
  onOpenCapture,
  onOpenSettings,
}: MobileAgendaProps) {
  const [selectedDay, setSelectedDay] = useState('28');

  const activeItems = items.filter((i) => !i.deletedAt && i.status !== 'archived');
  const attentionList = activeItems.filter(
    (i) => (i.kind === 'conflict_review' || i.status === 'inbox' || i.priority === 3) && i.status !== 'done'
  );
  const eveningList = activeItems.filter(
    (i) => i.kind !== 'conflict_review' && i.status !== 'inbox' && i.priority < 3 && i.status !== 'done'
  );

  return (
    <div className="flex md:hidden flex-col h-full w-full">
      <header
        className="glass-header px-5 pt-5 pb-3.5 flex items-end justify-between"
        style={{ borderBottom: '1px solid var(--t-line)' }}
      >
        <div>
          <div className="text-xs font-mono-num" style={{ color: 'var(--t-accent-text)' }}>
            Dec {selectedDay} · Monday
          </div>
          <h2 className="text-[22px] font-medium tracking-[-0.02em] mt-0.5">Today</h2>
        </div>
        <div className="text-xs font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
          {unsyncedCount > 0 ? `${unsyncedCount} unsynced` : `${attentionList.length} pending`}
        </div>
      </header>

      {/* Things 3 / Capacities 7-day strip */}
      <div
        className="glass-main px-4 py-2.5 flex items-center justify-between text-xs font-mono-num"
        style={{ borderBottom: '1px solid var(--t-line)' }}
      >
        {WEEK_STRIP.map((d) => {
          const active = d.date === selectedDay;
          return (
            <button
              key={d.date}
              type="button"
              onClick={() => setSelectedDay(d.date)}
              className="flex flex-col items-center gap-1 py-1.5 px-2.5 rounded-[8px] cursor-pointer"
              style={
                active
                  ? {
                      backgroundColor: 'var(--t-accent-soft)',
                      border: '1px solid var(--t-accent-border)',
                      color: 'var(--t-accent-text)',
                      boxShadow: 'var(--t-specular)',
                    }
                  : { color: 'var(--t-ink-3)' }
              }
            >
              <span>{d.day}</span>
              <span>{d.date}</span>
            </button>
          );
        })}
      </div>

      {/* Main Agenda scroll area */}
      <div className="flex-1 glass-main overflow-y-auto px-5 py-4 space-y-6 pb-20">
        <section className="space-y-2">
          <div className="text-xs font-medium" style={{ color: 'var(--t-ink-3)' }}>
            Attention queue
          </div>
          <div>
            {attentionList.map((item) => (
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
                  className="mt-0.5 shrink-0"
                  style={{ color: 'var(--t-ink-3)' }}
                  aria-label="Complete item"
                >
                  {item.status === 'done' ? (
                    <CheckCircle2 size={17} strokeWidth={1.5} style={{ color: 'var(--t-ok)' }} />
                  ) : (
                    <Circle size={17} strokeWidth={1.5} />
                  )}
                </button>
                <div className="min-w-0 flex-1">
                  <div className="text-[14px] font-medium leading-snug">{item.title}</div>
                  <div className="text-xs mt-0.5 font-mono-num" style={{ color: 'var(--t-accent-text)' }}>
                    {item.kind.replace('_', ' ')}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="space-y-2">
          <div className="text-xs font-medium" style={{ color: 'var(--t-ink-3)' }}>
            This evening
          </div>
          <div>
            {eveningList.map((item) => (
              <div
                key={item.id}
                onClick={() => onSelectItem(item.id)}
                className="py-2.5 flex items-start gap-3"
                style={{ borderTop: '1px solid var(--t-line)' }}
              >
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleDone(item);
                  }}
                  className="mt-0.5 shrink-0"
                  style={{ color: 'var(--t-ink-3)' }}
                  aria-label="Complete item"
                >
                  <Circle size={17} strokeWidth={1.5} />
                </button>
                <div className="min-w-0 flex-1">
                  <div className="text-[14px]">{item.title}</div>
                  <div className="text-xs font-mono-num mt-0.5" style={{ color: 'var(--t-ink-3)' }}>
                    {item.dueAt
                      ? new Date(item.dueAt).toLocaleDateString('en-IN', {
                          month: 'short',
                          day: 'numeric',
                        })
                      : 'Unscheduled'}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Bottom Tab Bar: Today / Inbox / + / Notes / More */}
      <nav
        className="glass-rail px-5 pt-2 pb-4 flex items-center justify-between shrink-0"
        style={{ borderTop: '1px solid var(--t-line)' }}
        aria-label="Mobile navigation"
      >
        <button
          type="button"
          onClick={() => onChangeView('timeline')}
          className="flex flex-col items-center gap-1 text-xs"
          style={{ color: view === 'timeline' ? 'var(--t-accent-text)' : 'var(--t-ink-3)' }}
        >
          <ListTree size={17} strokeWidth={1.5} />
          <span>Today</span>
        </button>

        <button
          type="button"
          onClick={() => onChangeView('attention')}
          className="flex flex-col items-center gap-1 text-xs"
          style={{ color: view === 'attention' ? 'var(--t-accent-text)' : 'var(--t-ink-3)' }}
        >
          <Inbox size={17} strokeWidth={1.5} />
          <span>Inbox</span>
        </button>

        <button
          type="button"
          onClick={onOpenCapture}
          className="w-10 h-10 rounded-full flex items-center justify-center"
          style={{
            backgroundColor: 'var(--t-accent)',
            color: 'var(--t-accent-ink)',
            boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.32)',
          }}
          aria-label="Capture item"
        >
          <Plus size={18} strokeWidth={1.75} />
        </button>

        <button
          type="button"
          onClick={() => onChangeView('notes')}
          className="flex flex-col items-center gap-1 text-xs"
          style={{ color: view === 'notes' ? 'var(--t-accent-text)' : 'var(--t-ink-3)' }}
        >
          <FileText size={17} strokeWidth={1.5} />
          <span>Notes</span>
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          className="flex flex-col items-center gap-1 text-xs"
          style={{ color: 'var(--t-ink-3)' }}
        >
          <LayoutGrid size={17} strokeWidth={1.5} />
          <span>More</span>
        </button>
      </nav>
    </div>
  );
}
