import { useMemo, useState } from 'react';
import {
  CalendarCheck,
  CheckCircle2,
  Circle,
  FileText,
  FolderKanban,
  GanttChart,
  Inbox,
  LayoutGrid,
  PenTool,
  Plus,
  Settings,
} from 'lucide-react';
import { isCanvasNote } from '@triage/shared';
import type { Item, Note } from '@triage/shared';
import type { NavView } from './Sidebar.tsx';

interface MobileAgendaProps {
  items: Item[];
  notes: Note[];
  view: NavView;
  unsyncedCount: number;
  onChangeView: (view: NavView) => void;
  onToggleDone: (item: Item) => void;
  onSelectItem: (id: string) => void;
  onOpenCapture: () => void;
  onOpenSettings: () => void;
  onCreateNote: (title: string, folder: string) => Promise<string | void> | void;
}

type MobileTab = 'today' | 'inbox' | 'notes' | 'more';

export function MobileAgenda({
  items,
  notes,
  unsyncedCount,
  onChangeView,
  onToggleDone,
  onSelectItem,
  onOpenCapture,
  onOpenSettings,
  onCreateNote,
}: MobileAgendaProps) {
  const [mobileTab, setMobileTab] = useState<MobileTab>('today');
  const [dayOffset, setDayOffset] = useState(0);

  const weekStrip = useMemo(() => {
    const base = new Date();
    const start = new Date(base.getFullYear(), base.getMonth(), base.getDate());
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(start.getTime() + i * 86_400_000);
      return {
        offset: i,
        weekday: d.toLocaleDateString('en-IN', { weekday: 'narrow' }),
        dateNum: d.getDate(),
        fullLabel: d.toLocaleDateString('en-IN', { month: 'short', day: 'numeric', weekday: 'long' }),
      };
    });
  }, []);

  const activeDay = weekStrip[dayOffset] ?? weekStrip[0]!;
  const activeItems = items.filter((i) => !i.deletedAt && i.status !== 'archived');
  const inboxList = activeItems.filter((i) => (i.status === 'inbox' || i.kind === 'conflict_review') && i.status !== 'done');
  const todayList = activeItems.filter((i) => i.status !== 'done' && i.status !== 'inbox');
  const markdownNotes = notes.filter((n) => !n.deletedAt && !isCanvasNote(n));

  return (
    <div className="flex md:hidden flex-col h-full w-full" style={{ backgroundColor: 'var(--t-bg)' }}>
      {/* Mobile Header */}
      <header
        className="px-5 pt-5 pb-3.5 flex items-end justify-between"
        style={{ borderBottom: '1px solid var(--t-line)' }}
      >
        <div>
          <div className="text-xs font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
            {activeDay.fullLabel}
          </div>
          <h2 className="text-[22px] font-medium tracking-[-0.02em] mt-0.5 capitalize">
            {mobileTab === 'more' ? 'Workspace' : mobileTab}
          </h2>
        </div>
        <div className="text-xs font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
          {unsyncedCount > 0 ? `${unsyncedCount} unsynced` : `${inboxList.length} inbox`}
        </div>
      </header>

      {/* 7-day strip on Today tab */}
      {mobileTab === 'today' && (
        <div
          className="px-4 py-2.5 flex items-center justify-between text-xs font-mono-num"
          style={{ borderBottom: '1px solid var(--t-line)' }}
        >
          {weekStrip.map((d) => {
            const active = d.offset === dayOffset;
            return (
              <button
                key={d.offset}
                type="button"
                onClick={() => setDayOffset(d.offset)}
                className="flex flex-col items-center gap-1 py-1.5 px-2.5 rounded-[8px] cursor-pointer"
                style={{
                  backgroundColor: active ? 'var(--t-active)' : 'transparent',
                  color: active ? 'var(--t-ink-1)' : 'var(--t-ink-3)',
                  fontWeight: active ? 500 : 400,
                }}
              >
                <span>{d.weekday}</span>
                <span>{d.dateNum}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Working Tab Views */}
      <div className="flex-1 overflow-y-auto subtle-scroll px-5 py-4 space-y-6 pb-20">
        {mobileTab === 'today' && (
          <>
            <section className="space-y-1">
              <div
                className="text-[11px] font-medium uppercase tracking-[0.06em] pb-1"
                style={{ color: 'var(--t-ink-3)' }}
              >
                Today
              </div>
              {inboxList.length === 0 && todayList.length === 0 ? (
                <div className="py-8 text-xs" style={{ color: 'var(--t-ink-3)' }}>
                  Nothing pending today. Tap + to capture.
                </div>
              ) : (
                <div>
                  {[...inboxList, ...todayList.slice(0, 6)].map((item) => (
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

            {todayList.length > 6 && (
              <section className="space-y-1">
                <div
                  className="text-[11px] font-medium uppercase tracking-[0.06em] pb-1"
                  style={{ color: 'var(--t-ink-3)' }}
                >
                  This evening
                </div>
                {todayList.slice(6).map((item) => (
                  <div
                    key={item.id}
                    onClick={() => onSelectItem(item.id)}
                    className="py-2.5 flex items-start gap-3"
                    style={{ borderTop: '1px solid var(--t-line)' }}
                  >
                    <Circle size={16} strokeWidth={1.5} className="mt-0.5 shrink-0" style={{ color: 'var(--t-ink-3)' }} />
                    <div className="text-[14px]">{item.title}</div>
                  </div>
                ))}
              </section>
            )}
          </>
        )}

        {mobileTab === 'inbox' && (
          <section className="space-y-1">
            {inboxList.length === 0 ? (
              <div className="py-10 text-center text-xs" style={{ color: 'var(--t-ink-3)' }}>
                Inbox zero.
              </div>
            ) : (
              inboxList.map((item) => (
                <div
                  key={item.id}
                  onClick={() => onSelectItem(item.id)}
                  className="py-3 flex items-start justify-between gap-3"
                  style={{ borderBottom: '1px solid var(--t-line)' }}
                >
                  <div className="min-w-0">
                    <div className="text-[14px] font-medium">{item.title}</div>
                    {item.bodyMd && (
                      <div className="text-xs truncate mt-0.5" style={{ color: 'var(--t-ink-3)' }}>
                        {item.bodyMd}
                      </div>
                    )}
                  </div>
                  <span className="text-[11px] font-mono-num shrink-0" style={{ color: 'var(--t-ink-3)' }}>
                    {item.kind.replace('_', ' ')}
                  </span>
                </div>
              ))
            )}
          </section>
        )}

        {mobileTab === 'notes' && (
          <section className="space-y-3">
            <button
              type="button"
              onClick={() => {
                void onCreateNote('Mobile note', 'General');
                onChangeView('notes');
              }}
              className="w-full h-9 rounded-[8px] text-xs font-medium cursor-pointer"
              style={{ backgroundColor: 'var(--t-primary-bg)', color: 'var(--t-primary-fg)' }}
            >
              + New note
            </button>
            <div>
              {markdownNotes.map((note) => (
                <button
                  key={note.id}
                  type="button"
                  onClick={() => onChangeView('notes')}
                  className="w-full py-3 text-left flex items-center justify-between gap-3"
                  style={{ borderBottom: '1px solid var(--t-line)' }}
                >
                  <div className="min-w-0">
                    <div className="text-[14px] truncate">{note.title}</div>
                    <div className="text-[11px] font-mono-num" style={{ color: 'var(--t-ink-3)' }}>
                      {note.folder}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </section>
        )}

        {mobileTab === 'more' && (
          <div className="space-y-1">
            {[
              { label: 'Roadmap (Timeline · Kanban · Table)', icon: GanttChart, onRun: () => onChangeView('roadmap') },
              { label: 'Canvas Studio (tldraw)', icon: PenTool, onRun: () => onChangeView('canvas') },
              { label: 'Projects directory', icon: FolderKanban, onRun: () => onChangeView('projects') },
              { label: 'Settings & sync', icon: Settings, onRun: onOpenSettings },
            ].map((row) => {
              const Icon = row.icon;
              return (
                <button
                  key={row.label}
                  type="button"
                  onClick={row.onRun}
                  className="w-full py-3.5 px-2 flex items-center gap-3 text-left text-[14px] row-hover"
                  style={{ borderBottom: '1px solid var(--t-line)' }}
                >
                  <Icon size={16} strokeWidth={1.5} style={{ color: 'var(--t-ink-3)' }} />
                  <span>{row.label}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Bottom Tab Bar: Today / Inbox / + / Notes / More (ALL 4 tabs switch!) */}
      <nav
        className="px-5 pt-2 pb-4 flex items-center justify-between shrink-0"
        style={{
          backgroundColor: 'var(--t-sidebar)',
          borderTop: '1px solid var(--t-line)',
        }}
        aria-label="Mobile navigation"
      >
        <button
          type="button"
          onClick={() => {
            setMobileTab('today');
            onChangeView('today');
          }}
          className="flex flex-col items-center gap-1 text-[11px]"
          style={{ color: mobileTab === 'today' ? 'var(--t-ink-1)' : 'var(--t-ink-3)' }}
        >
          <CalendarCheck size={17} strokeWidth={1.5} />
          <span>Today</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setMobileTab('inbox');
            onChangeView('attention');
          }}
          className="flex flex-col items-center gap-1 text-[11px]"
          style={{ color: mobileTab === 'inbox' ? 'var(--t-ink-1)' : 'var(--t-ink-3)' }}
        >
          <Inbox size={17} strokeWidth={1.5} />
          <span>Inbox</span>
        </button>

        <button
          type="button"
          onClick={onOpenCapture}
          className="w-10 h-10 rounded-full flex items-center justify-center"
          style={{
            backgroundColor: 'var(--t-primary-bg)',
            color: 'var(--t-primary-fg)',
          }}
          aria-label="Capture item"
        >
          <Plus size={18} strokeWidth={1.75} />
        </button>

        <button
          type="button"
          onClick={() => {
            setMobileTab('notes');
            onChangeView('notes');
          }}
          className="flex flex-col items-center gap-1 text-[11px]"
          style={{ color: mobileTab === 'notes' ? 'var(--t-ink-1)' : 'var(--t-ink-3)' }}
        >
          <FileText size={17} strokeWidth={1.5} />
          <span>Notes</span>
        </button>

        <button
          type="button"
          onClick={() => setMobileTab('more')}
          className="flex flex-col items-center gap-1 text-[11px]"
          style={{ color: mobileTab === 'more' ? 'var(--t-ink-1)' : 'var(--t-ink-3)' }}
        >
          <LayoutGrid size={17} strokeWidth={1.5} />
          <span>More</span>
        </button>
      </nav>
    </div>
  );
}
